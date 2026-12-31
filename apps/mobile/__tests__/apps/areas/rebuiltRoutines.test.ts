/**
 * @jest-environment jsdom
 */
/**
 * The routines section the Areas app draws (`packages/areas/screens/AreaRoutines.tsx`, `RoutineEditor.tsx`), behind the
 * same switch as the rest of the panel: it writes what today's section writes, once and in order, and says the same of
 * each run.
 *
 * Sabotage, confirmed: a change written from the first draft and not the last one written, a move that forgets where the
 * routine went, Run now offered on a paused routine, a second press sent twice, the last day turned off,
 * or the editor keyed by its path.
 */
import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { createRoot, type Root } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { Draft, RoutineRow } from "../../../features/console/files/folderPage/areas/areaRoutines";
import type { PanelRoutinesTools } from "../../../features/console/files/folderPage/areas/PanelRoutines";
import { RebuiltRoutines } from "../../../features/console/files/folderPage/areas/rebuiltRoutines";
import { all, one, press, strip } from "../../projectPage/fixtures";

const NOW = Date.UTC(2026, 11, 9, 15);
const LOOP = "areas/finance/routines/daily/loop.md";
const CLOSE = "areas/finance/routines/monthly/close.md";
const ROWS: RoutineRow[] = [
  { path: LOOP, title: "Manager loop", when: "Weekdays at 10 am", mode: "Manager", paused: false, problem: null, next: null, last: { at: NOW - 60_000, outcome: "sent", answeredAt: null } },
  { path: CLOSE, title: "Month-end close", when: "Monthly on the 1st at 4 pm", mode: null, paused: true, problem: null, next: null, last: { at: null, outcome: null, answeredAt: null } },
];
const DRAFT: Draft = { name: "Manager loop", repeats: "Daily", folder: "daily", days: [0, 1, 2, 3, 4], times: ["9 am"], everyHours: 3, paused: false, monthDay: null };

let mounted: Root | null = null;
let container: HTMLElement | null = null;
afterEach(() => {
  if (mounted !== null) act(() => mounted!.unmount());
  mounted = null;
  container?.remove();
  container = null;
});

async function render(more: Partial<PanelRoutinesTools> = {}) {
  const tools: PanelRoutinesTools = {
    area: "areas/finance",
    root: "areas",
    areaName: "Finance",
    routines: ROWS,
    budget: { bot: "Ledger", used: 5, cap: 20 },
    pulse: ["Improve metric loop"],
    canEdit: true,
    now: NOW,
    draftOf: (path) => (path === LOOP ? DRAFT : null),
    create: async () => null,
    change: async (path) => ({ path }),
    hasBot: true,
    pulseIsOn: true,
    pulseOn: async () => null,
    open: () => {},
    runNow: async () => null,
    ...more,
  };
  container ??= document.body.appendChild(document.createElement("div"));
  mounted ??= createRoot(container);
  const metrics = { frame: { x: 0, y: 0, width: 1440, height: 900 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
  await act(async () => mounted!.render(createElement(SafeAreaProvider, { initialMetrics: metrics }, createElement(RebuiltRoutines, { tools, compact: false }))));
}
async function type(id: string, value: string) {
  const input = one(id) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => void input.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
}
/** Two presses before the first is drawn. */
const twice = (id: string) => act(async () => {
  one(id).click();
  one(id).click();
});
const words = () => strip(one("area-panel-routine-words").textContent);
const said = () => strip(one("area-panel-routines").textContent);
/** An answer that comes when the test says so. */
function later<T>() {
  let give!: (value: T) => void;
  const answer = new Promise<T>((done) => (give = done));
  return { answer, give };
}

describe("the rows", () => {
  test("each says its schedule and how its last run went", async () => {
    await render();
    expect(one(`area-panel-routine-${LOOP}`).getAttribute("aria-label")).toMatch(/^Manager loop, for the Manager, Weekdays at 10 am, last run: Not answered yet/);
    expect(one(`area-panel-routine-${CLOSE}`).textContent).toContain("Paused · Monthly on the 1st at 4 pm");
    expect(one(`area-panel-routine-${CLOSE}`).textContent).toContain("Hasn't run yet");
    expect(strip(one("area-panel-routines-budget").textContent)).toBe("Ledger · 5% of its 20% here this week");
  });

  test("a spent week, no bot, and an area with none are said in words", async () => {
    await render({ budget: { bot: "Ledger", used: 20, cap: 20 } });
    expect(said()).toContain("Ledger has spent its 20% here this week. Routines wait until Monday.");
    await render({ budget: null });
    expect(said()).toContain("This area names no bot, so its routines aren't sent.");
    expect(all(`area-panel-routine-run-${LOOP}`)).toHaveLength(0);
    await render({ routines: [] });
    expect(said()).toContain("No routines yet. Context sends each one to Ledger on time");
    expect(all("area-panel-routines-budget")).toHaveLength(0);
  });

  test("Run now sends that one, once, and says why when it didn't go", async () => {
    const asked: string[] = [];
    const { answer, give } = later<string | null>();
    await render({ runNow: (path) => (asked.push(path), answer) });
    await twice(`area-panel-routine-run-${LOOP}`);
    expect(asked).toEqual([LOOP]);
    expect(all(`area-panel-routine-edit-${LOOP}`)).toHaveLength(0);
    await act(async () => give("It was just sent."));
    expect(said()).toContain("It was just sent.");
    // A paused one has nothing to send.
    expect(all(`area-panel-routine-run-${CLOSE}`)).toHaveLength(0);
  });
});

describe("adding", () => {
  test("writes the name, the days and the times that were picked", async () => {
    const made: Draft[] = [];
    await render({ create: async (draft) => (made.push(draft), null) });
    await press(one("area-panel-routine-add"));
    await type("area-panel-routine-name", "Pipeline check");
    await press(one("area-panel-routine-day-5"));
    await press(one("area-panel-routine-day-6"));
    await press(one("area-panel-routine-time-add"));
    await type("area-panel-routine-time-new", "1pm");
    await press(one("area-panel-routine-time-add"));
    await type("area-panel-routine-time-new", "8:30");
    expect(words()).toBe("Weekdays at 8:30 am, 9 am and 1 pm, New York time.");
    await press(one("area-panel-routine-create"));
    expect(made).toEqual([{ ...DRAFT, name: "Pipeline check", times: ["8:30 am", "9 am", "1 pm"] }]);
    expect(all("area-panel-routine-new")).toHaveLength(0);
  });

  test("a refusal keeps what was typed and says why; a time that isn't one is refused", async () => {
    await render({ create: async () => "Finance already has one by that name." });
    await press(one("area-panel-routine-add"));
    await type("area-panel-routine-name", "Pipeline check");
    await press(one("area-panel-routine-time-add"));
    await type("area-panel-routine-time-new", "soon");
    expect(said()).toContain("Write a time like 2 pm or 14:00.");
    await type("area-panel-routine-time-new", "");
    await press(one("area-panel-routine-create"));
    expect(said()).toContain("Finance already has one by that name.");
    expect((one("area-panel-routine-name") as HTMLInputElement).value).toBe("Pipeline check");
  });

  test("the only day and the only time stay", async () => {
    await render();
    await press(one("area-panel-routine-add"));
    await press(one("area-panel-routine-repeats-Weekly"));
    expect(words()).toBe("Mondays at 9 am, New York time.");
    await press(one("area-panel-routine-day-0"));
    expect(one("area-panel-routine-day-0").getAttribute("aria-pressed")).toBe("true");
    expect(all("area-panel-routine-time-remove-9 am")).toHaveLength(0);
  });
});

describe("editing", () => {
  test("two quick changes are written in order, each from the one before", async () => {
    const wrote: [Draft, Draft][] = [];
    const first = later<{ path: string }>();
    await render({ change: (path, before, after) => (wrote.push([before, after]), wrote.length === 1 ? first.answer : Promise.resolve({ path })) });
    await press(one(`area-panel-routine-${LOOP}`));
    await press(one("area-panel-routine-day-5"));
    await press(one("area-panel-routine-day-6"));
    expect(wrote).toHaveLength(1);
    await act(async () => first.give({ path: LOOP }));
    expect(wrote.map(([before, after]) => [before.days.length, after.days.length])).toEqual([[5, 6], [6, 7]]);
  });

  test("a routine that moved is written where it went, and its editor stays", async () => {
    const moved = "areas/finance/routines/weekly/loop.md";
    const at: string[] = [];
    const first = later<{ path: string }>();
    await render({ change: (path) => (at.push(path), at.length === 1 ? first.answer : Promise.resolve({ path })) });
    await press(one(`area-panel-routine-${LOOP}`));
    await press(one("area-panel-routine-repeats-Weekly"));
    // Pressed while the move is still on its way.
    await press(one("area-panel-routine-day-0"));
    await act(async () => first.give({ path: moved }));
    expect(at).toEqual([LOOP, moved]);
    expect(all(`area-panel-routine-edit-${moved}`)).toHaveLength(1);
  });

  test.each(["the answer", "the notes"])("the same editor stays through a move, with %s first", async (came) => {
    const moved = "areas/finance/routines/weekly/loop.md";
    const { answer, give } = later<{ path: string }>();
    const tools = { change: () => answer };
    const after = { routines: [ROWS[1]!, { ...ROWS[0]!, path: moved }], draftOf: (path: string) => (path === moved ? DRAFT : null) };
    await render(tools);
    await press(one(`area-panel-routine-${LOOP}`));
    const field = one("area-panel-routine-name");
    await press(one("area-panel-routine-repeats-Weekly"));
    const steps = [() => act(async () => give({ path: moved })), () => render({ ...tools, ...after })];
    for (const step of came === "the notes" ? steps.reverse() : steps) {
      await step();
      expect(one("area-panel-routine-name")).toBe(field);
    }
    expect(one("area-panel-routine-name")).toBe(field);
    expect(one("area-panel-routine-repeats-Weekly").getAttribute("aria-checked")).toBe("true");
  });

  test("a change still waiting is written to its own routine after another is opened", async () => {
    const at: string[] = [];
    const first = later<{ path: string }>();
    await render({ draftOf: () => DRAFT, change: (path) => (at.push(path), at.length === 1 ? first.answer : Promise.resolve({ path })) });
    await press(one(`area-panel-routine-${LOOP}`));
    await press(one("area-panel-routine-day-5"));
    await press(one("area-panel-routine-day-6"));
    await press(one(`area-panel-routine-${CLOSE}`));
    await act(async () => first.give({ path: LOOP }));
    expect(at).toEqual([LOOP, LOOP]);
  });

  test("a refused change goes back and says why", async () => {
    await render({ change: async () => ({ problem: "Someone else changed this." }) });
    await press(one(`area-panel-routine-${LOOP}`));
    await press(one("area-panel-routine-day-5"));
    expect(said()).toContain("Someone else changed this.");
    expect(words()).toBe("Weekdays at 9 am, New York time.");
  });

  test("a refusal while other changes wait shows what the last one saved", async () => {
    const first = later<{ problem: string }>();
    const second = later<{ path: string }>();
    let asked = 0;
    await render({ change: (path) => ((asked += 1) === 1 ? first.answer : asked === 2 ? second.answer : Promise.resolve({ path })) });
    await press(one(`area-panel-routine-${LOOP}`));
    await press(one("area-panel-routine-day-5"));
    await press(one("area-panel-routine-day-6"));
    await act(async () => first.give({ problem: "Try again." }));
    expect(words()).toBe("Every day at 9 am, New York time.");
    await press(one("area-panel-routine-day-0"));
    await act(async () => second.give({ path: LOOP }));
    expect(words()).toBe("Sun, Tue, Wed, Thu, Fri, Sat at 9 am, New York time.");
    expect(said()).not.toContain("Try again.");
  });

  test("how many hours is picked, and Open the job opens where it moved to", async () => {
    const moved = "areas/finance/routines/every-4-hours/loop.md";
    const wrote: Draft[] = [];
    const opened: string[] = [];
    await render({ draftOf: () => ({ ...DRAFT, repeats: "Hourly", folder: "every-3-hours", times: [] }), change: async (_path, _before, after) => (wrote.push(after), { path: moved }), open: (path) => void opened.push(path) });
    await press(one(`area-panel-routine-${LOOP}`));
    await press(one("area-panel-routine-hours"));
    for (let tries = 0; tries < 50 && all("area-panel-routine-hours-4").length === 0; tries++) await act(async () => void (await new Promise((done) => setTimeout(done, 10))));
    await press(one("area-panel-routine-hours-4"));
    expect(wrote.at(-1)!.everyHours).toBe(4);
    await press(one("area-panel-routine-open"));
    expect(opened).toEqual([moved]);
  });

  test("pausing is written, and a name left empty is not", async () => {
    const wrote: Draft[] = [];
    await render({ change: async (path, _before, after) => (wrote.push(after), { path }) });
    await press(one(`area-panel-routine-${LOOP}`));
    await press(one("area-panel-routine-runs"));
    expect(wrote).toEqual([{ ...DRAFT, paused: true }]);
    await type("area-panel-routine-name", " ");
    expect(said()).toContain("A routine needs a name, so the old one is kept.");
    expect(wrote).toHaveLength(1);
  });
});

test("pulse checks are turned on once, and are not offered once they run", async () => {
  let turned = 0;
  const { answer, give } = later<string | null>();
  await render({ routines: [], pulseIsOn: false, pulseOn: () => ((turned += 1), answer) });
  expect(said()).toContain("Adds Improve metric loop.");
  await twice("area-panel-pulse");
  await act(async () => give(null));
  expect(turned).toBe(1);
  await render();
  expect(all("area-panel-pulse")).toHaveLength(0);
});

test("a reader sees the routines and changes none", async () => {
  await render({ canEdit: false, create: undefined, change: undefined, pulseOn: undefined, runNow: undefined, pulseIsOn: false });
  expect(said()).toContain("Manager loop");
  await press(one(`area-panel-routine-${LOOP}`));
  for (const id of [`area-panel-routine-edit-${LOOP}`, `area-panel-routine-run-${LOOP}`, "area-panel-routine-add", "area-panel-pulse"]) expect(all(id)).toHaveLength(0);
});
