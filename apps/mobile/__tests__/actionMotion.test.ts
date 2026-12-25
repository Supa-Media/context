/**
 * @jest-environment jsdom
 *
 * WHAT YOU DO MOVES ONCE, WHERE YOU DID IT (UI guide, section 6).
 *
 *  1. A switch slides at the middle speed and a tick is drawn at the quick one; neither plays as the page opens.
 *  2. The highlighter swipes on, slowly, behind something just picked: a choice, and a name that is only marked while
 *     it is picked. One already picked when the page opens is simply there, and so is a palette's place.
 *  3. A status that changes fades, then its mark is drawn on; its words changing under the same status do not.
 *  4. Under reduced motion all of them are at once.
 *  5. Checking off a task draws its line, and the fifth in a minute does not.
 *
 * SABOTAGE: start `useEased` at 0 whatever `on` is and 1 fails; drop `settled` from `SketchBox` and 2 fails; key
 * `useStatusChange` on the words and 3 fails; drop its `reduced` branch and 4 fails; raise `LINES_A_MINUTE` and 5 fails.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Animated } from "react-native";
import { CheckBox } from "../features/design/components/CheckBox";
import { PickedName } from "../features/design/components/PickedName";
import { StatusWords, type StatusTone } from "../features/design/components/StatusWords";
import { Switch } from "../features/design/components/Switch";
import { SwipeChoice } from "../features/design/components/sketch/SwipeChoice";
import { ThemeProvider } from "../features/design/theme";
import { motion } from "../features/design/tokens/motion";
import { drawsLine } from "../features/console/files/livePreview/tickMotion";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mockReduced = false;
jest.mock("../features/design/components/Reveal", () => ({
  ...(jest.requireActual("../features/design/components/Reveal") as object),
  useSharedReducedMotion: () => mockReduced,
}));

let root: Root;
let host: HTMLElement;
let timing: ReturnType<typeof jest.spyOn>;
const speeds = () => (timing.mock.calls as unknown as [unknown, { duration: number }][]).map(([, config]) => config.duration);
const draw = (element: ReactElement) => act(() => root.render(createElement(ThemeProvider, null, element)));

/** jsdom lays nothing out, and a mark is drawn to the size of its words. */
beforeAll(() => {
  class Reporting {
    constructor(private readonly report: (entries: { target: Element }[]) => void) {}
    observe(target: Element) {
      queueMicrotask(() => this.report([{ target }]));
    }
    unobserve() {}
    disconnect() {}
  }
  (window as unknown as { ResizeObserver: unknown }).ResizeObserver = Reporting;
  for (const [property, value] of [["offsetWidth", 60], ["offsetHeight", 20]] as const) {
    Object.defineProperty(HTMLElement.prototype, property, { configurable: true, get: () => value });
  }
});

/** Animations started and not yet finished; `finish` lands them. */
let running: { value: Animated.Value; land: () => void }[] = [];
const finish = () => act(() => running.splice(0).forEach(({ land }) => land()));

beforeEach(() => {
  mockReduced = false;
  running = [];
  timing = jest.spyOn(Animated, "timing").mockImplementation(((value: Animated.Value, config: { toValue: number }) => ({
    start: (done?: (end: { finished: boolean }) => void) =>
      running.push({
        value,
        land: () => {
          value.setValue(config.toValue);
          done?.({ finished: true });
        },
      }),
    // As React Native has it: stopping an animation stops whatever is running on its value.
    stop: () => {
      running = running.filter((each) => each.value !== value);
    },
    reset: () => {},
  })) as never) as never;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.restoreAllMocks();
});

describe("a switch and a tick", () => {
  const both = (on: boolean) =>
    draw(createElement("div", null, createElement(Switch, { value: on, onValueChange: () => {}, label: "Tell me" }), createElement(CheckBox, { on })));

  test("move when they change, and not as the page opens", () => {
    both(true);
    expect(speeds()).toEqual([]);
    both(false);
    expect(speeds().sort()).toEqual([motion.quickMs, motion.layoutMs]);
  });

  test("change at once under reduced motion", () => {
    mockReduced = true;
    both(false);
    both(true);
    expect(speeds()).toEqual([]);
  });
});

describe("the highlighter", () => {
  const choice = (on: boolean) => draw(createElement(SwipeChoice, { label: "Everyone", on, onPress: () => {} }));
  const name = (on: boolean, cursor = false) => draw(createElement(PickedName, { on, seed: "plan", cursor, children: createElement("span", null, "Plan") }));
  /** Until the mark is drawn (`true`), which takes a round of layout, or one round of layout where there is none to draw. */
  const measured = async (marked = true) => {
    for (let turn = 0; turn < 200; turn += 1) {
      await act(() => new Promise<void>((done) => setTimeout(done, 5)));
      if (!marked || host.querySelector("svg") !== null) return;
    }
    throw new Error("no mark was drawn");
  };

  test.each([
    ["a choice", choice],
    ["a name marked only while picked", name],
  ])("swipes on behind %s just picked, in its own time", async (_, show) => {
    show(false);
    await measured(false);
    expect(speeds()).toEqual([]);
    show(true);
    await measured();
    expect(speeds()).toEqual([motion.highlightMs]);
  });

  test("is simply there behind what was already picked", async () => {
    choice(true);
    await measured();
    name(true);
    await measured();
    expect(speeds()).toEqual([]);
  });

  test("does not trail the arrow keys in a palette", async () => {
    name(false, true);
    name(true, true);
    await measured();
    expect(speeds()).toEqual([]);
  });
});

describe("a status", () => {
  const status = (tone: StatusTone, words: string) => draw(createElement(StatusWords, { tone, children: words }));

  test("fades what it was, then draws what it is", () => {
    status("track", "On track");
    status("blocked", "Blocked");
    expect(host.textContent).toBe("On track");
    expect(speeds()).toEqual([motion.quickMs]);
    finish();
    expect(host.textContent).toBe("Blocked");
    expect(speeds()).toContain(motion.crossMs);
    // And it comes all the way back.
    finish();
    expect(getComputedStyle(host.firstElementChild!.querySelector("[dir]")!.parentElement!).opacity).toBe("1");
  });

  test("changed back before it had gone comes all the way back", () => {
    status("track", "On track");
    status("blocked", "Blocked");
    status("track", "On track");
    expect(host.textContent).toBe("On track");
    // The fade was stopped part way; what is running now is the way back.
    expect((timing.mock.calls as unknown as [unknown, { toValue: number }][]).at(-1)![1].toValue).toBe(1);
  });

  test("the same words under a better known tone do not move", () => {
    status("quiet", "On track");
    status("track", "On track");
    expect(speeds()).toEqual([]);
  });

  test("whose words alone change is drawn as it comes", () => {
    status("track", "Step 1 of 3");
    status("track", "Step 2 of 3");
    expect(host.textContent).toBe("Step 2 of 3");
    expect(speeds()).toEqual([]);
  });

  test("changes at once under reduced motion", () => {
    mockReduced = true;
    status("track", "On track");
    status("blocked", "Blocked");
    expect(host.textContent).toBe("Blocked");
    expect(speeds()).toEqual([]);
  });
});

test("the fifth task checked off in a minute is not crossed out, and the next minute starts again", () => {
  const second = 1_000;
  expect([0, 5, 10, 15, 20].map((at) => drawsLine(at * second))).toEqual([true, true, true, true, false]);
  expect(drawsLine(120 * second)).toBe(true);
});
