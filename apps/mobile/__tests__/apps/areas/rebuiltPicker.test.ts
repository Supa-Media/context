/**
 * @jest-environment jsdom
 */
/**
 * The metric picker the Areas app draws (`packages/areas/screens/MetricPicker.tsx`), behind the same switch as the panel:
 * it hands back the metric, the direction and the number today's picker hands back, once, and only when one is picked.
 *
 * Sabotage, confirmed: the shape handed back the other way round, an untouched goal rewritten, a second press saved twice, a metric that can't be
 * picked left pressable, or the dialog closed on a refusal.
 */
import { afterEach, expect, test } from "@jest/globals";
import { act, createElement } from "react";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { createRoot, type Root } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { MetricPickerProps } from "../../../features/console/files/folderPage/areas/MetricPicker";
import { RebuiltPicker } from "../../../features/console/files/folderPage/areas/rebuiltPicker";
import { all, one, press, strip } from "../../projectPage/fixtures";

const OPTIONS: MetricPickerProps["options"] = [
  { path: "data/metrics/revenue.md", name: "Revenue", line: "Stripe · used by Finance", series: [3, 4, 5], shown: "$9.40", duplicate: false },
  { path: "data/metrics/spend.md", name: "AI spend", line: "Cloudflare", series: [], shown: "$4.10", duplicate: false },
  { path: "data/metrics/revenue-2.md", name: "Revenue", line: "Has the name of the metric above; rename it to pick it", series: [], shown: "$2", duplicate: true },
];
const option = (name: string) => one(`metric-option-data/metrics/${name}.md`);

let mounted: Root | null = null;
let container: HTMLElement | null = null;
let calls: unknown[][] = [];
afterEach(() => {
  if (mounted !== null) act(() => mounted!.unmount());
  mounted = null;
  container?.remove();
  container = null;
  calls = [];
});

async function render(more: Partial<MetricPickerProps> = {}) {
  const props: MetricPickerProps = {
    area: "Finance",
    face: { kind: "nobody" },
    owner: null,
    aboutPath: "areas/finance/about.md",
    options: OPTIONS,
    known: true,
    current: "data/metrics/revenue.md",
    target: "at least $5",
    sheet: false,
    onNewMetric: () => void calls.push(["new"]),
    onConnect: () => void calls.push(["connect"]),
    onSave: async (picked, _mode, _value, target) => (calls.push(["save", picked.name, target]), null),
    onClose: () => void calls.push(["close"]),
    ...more,
  };
  container ??= document.body.appendChild(document.createElement("div"));
  mounted ??= createRoot(container);
  const metrics = { frame: { x: 0, y: 0, width: 1440, height: 900 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
  await act(async () => mounted!.render(createElement(SafeAreaProvider, { initialMetrics: metrics }, createElement(RebuiltPicker, props))));
}
async function type(id: string, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(one(id), value);
    one(id).dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function shape(word: string) {
  await press(one("metric-target-shape"));
  for (let tries = 0; tries < 50 && all(`metric-target-shape-${word}`).length === 0; tries++) await act(async () => void (await new Promise((done) => setTimeout(done, 10))));
  await press(one(`metric-target-shape-${word}`));
}
const said = () => strip(one("metric-picker").textContent);

test("it opens on the area's metric and its goal, said as the panel says it", async () => {
  await render();
  expect(option("revenue").getAttribute("aria-current")).toBe("true");
  expect(strip(one("metric-target-shape").textContent)).toBe("At least");
  expect((one("metric-target-value") as HTMLInputElement).value).toBe("$5");
  expect(strip(one("metric-target-hint").textContent)).toBe("On track when the latest value is at least $5.");
  expect(said()).toContain("Saves to areas/finance/about.md");
});

test("another metric, shape and number are handed back, and it closes", async () => {
  await render();
  await press(option("spend"));
  await shape("at-most");
  await type("metric-target-value", "$3");
  await press(one("metric-picker-save"));
  expect(calls).toEqual([["save", "AI spend", "at most $3"], ["close"]]);
});

test.each([
  ["0", "at most 0."],
  ["over $5", "over $5."],
  ["at most $600", "at most $600."],
  ["10 or more", "at least 10."],
  ["€500", "at least €500."],
  ["100 by Dec 31", "at least 100 by Dec 31."],
])("a goal nobody changed, %s, is said as it is judged and saved as it was written", async (target, said) => {
  await render({ target });
  expect(strip(one("metric-target-hint").textContent)).toBe(`On track when the latest value is ${said}`);
  await press(one("metric-picker-save"));
  expect(calls[0]).toEqual(["save", "Revenue", target]);
});

test("a goal with no number, or none, says it isn't judged", async () => {
  await render({ target: "by Dec 31" });
  expect(strip(one("metric-target-hint").textContent)).toBe("A goal with no number is shown and not judged.");
  await type("metric-target-value", "");
  expect(strip(one("metric-target-hint").textContent)).toBe("With no goal, the number is shown and not judged.");
  await press(one("metric-picker-save"));
  expect(calls[0]).toEqual(["save", "Revenue", null]);
});

test("metrics that arrive after it opens still find the area's own", async () => {
  await render({ options: [], known: false, current: null });
  await render();
  expect(option("revenue").getAttribute("aria-current")).toBe("true");
  await press(option("spend"));
  await render();
  expect(option("spend").getAttribute("aria-current")).toBe("true");
});

test("a second press saves once, and a refusal stays open and says why", async () => {
  let refuse!: (why: string) => void;
  const answer = new Promise<string>((done) => (refuse = done));
  await render({ onSave: (picked) => (calls.push(["save", picked.name]), answer) });
  await act(async () => {
    one("metric-picker-save").click();
    one("metric-picker-save").click();
  });
  await act(async () => refuse("Someone else changed this."));
  expect(calls).toEqual([["save", "Revenue"]]);
  expect(said()).toContain("Someone else changed this.");
});

test("with none picked there is nothing to save, and a name used twice can't be picked", async () => {
  await render({ current: null });
  expect(said()).toContain("Pick a metric to save.");
  await press(option("revenue-2"));
  await press(one("metric-picker-save"));
  expect(calls).toEqual([]);
  expect(option("revenue-2").getAttribute("aria-current")).toBeNull();
});

test("a value still being worked out is left blank, and said to a screen reader", async () => {
  await render({ options: [{ ...OPTIONS[0]!, shown: "…" }] });
  expect(said()).not.toContain("…");
  expect(option("revenue").getAttribute("aria-label")).toBe("Revenue, loading, Stripe · used by Finance");
});

test("typing finds by name or by where it comes from", async () => {
  await render();
  await type("metric-picker-search", "cloudf");
  expect(all("metric-option-data/metrics/revenue.md")).toHaveLength(0);
  expect(all("metric-option-data/metrics/spend.md")).toHaveLength(1);
  await type("metric-picker-search", "nothing like it");
  expect(said()).toContain("No matching metric");
  await press(one("metric-picker-clear"));
  expect(all("metric-option-data/metrics/revenue.md")).toHaveLength(1);
});

test("a workspace with no metrics offers a source, and only to somebody who may connect one", async () => {
  await render({ options: [], known: false });
  expect(all("metric-picker-empty")).toHaveLength(0);
  await render({ options: [] });
  await press(one("metric-picker-connect"));
  expect(calls).toEqual([["connect"]]);
  await render({ options: [], onConnect: undefined, onNewMetric: undefined });
  expect(all("metric-picker-connect")).toHaveLength(0);
  expect(said()).toContain("Someone who can edit this workspace can connect a source.");
});

test("in a short window the goal scrolls with the metrics, so Save stays in reach", async () => {
  const tall = window.innerHeight;
  const resize = (height: number) => act(async () => {
    Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: height });
    Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 1000 });
    window.dispatchEvent(new Event("resize"));
  });
  const together = () => one("metric-picker").querySelector('[data-testid^="metric-option"]')!.closest('[class*="overflowY"], [class*="WebkitOverflowScrolling"]')!.contains(one("metric-target-value"));
  await resize(400);
  await render();
  expect(together()).toBe(true);
  act(() => mounted!.unmount());
  mounted = null;
  await resize(900);
  await render();
  expect(together()).toBe(false);
  // A phone browser's keyboard shrinks the window while somebody types the goal: the field stays, and stays focused.
  const field = one("metric-target-value");
  // The dialog puts the first focus in the search a moment after it opens.
  await act(async () => void (await new Promise((done) => setTimeout(done, 60))));
  act(() => field.focus());
  await resize(400);
  expect(one("metric-target-value")).toBe(field);
  expect(document.activeElement).toBe(field);
  await resize(tall);
});
