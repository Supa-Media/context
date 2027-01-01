/**
 * @jest-environment jsdom
 *
 * Metrics as rows say what they said before the move: the same words, names, roles, trends and presses, on a computer
 * and a phone.
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MetricRows } from "../../../apps/mobile/features/console/files/data/MetricRows";
import { ThemeProvider } from "../../../apps/mobile/features/design/theme";
import moved from "./moved.cjs";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WAS = moved.was("rows");

/** The old file fills in the trend and the note's mark; the rows themselves are the package's. */
function drawnByThePackage() {
  moved.there("packages/metrics/screens/MetricRows.tsx");
  const host = readFileSync(moved.there(`${moved.DATA}/MetricRows.tsx`), "utf8");
  expect(host).toContain('"@context/metrics/screens"');
  expect(host).not.toMatch(/StyleSheet|TableRow|Pressable/);
}

const metric = (slug: string, more: object) => ({
  path: `data/metrics/${slug}.md`, slug, name: slug.replace(/-/g, " "), shown: "12", status: "ok", problem: null, series: [4, 9, 12], target: 10, state: "met",
  parts: [{ t: "fn", text: "count" }], period: "week", usedBy: "Kitchen", inputs: "Till", inputPaths: [], reads: ["data/till"], formula: "count(till/orders.id)", ...more,
});
const METRICS = [
  metric("orders-served", {}),
  metric("waste", { shown: "Hidden", status: "hidden", series: [], usedBy: null }),
  metric("bad-formula", { shown: "—", status: "error", problem: "Expected \")\" to close sum(.", parts: [], series: [3], usedBy: "Front of house" }),
  metric("slow-tables", { problem: "needs a date", usedBy: null, inputs: "" }),
];
const CASES = {
  computer: { compact: false, header: true, selected: "data/metrics/waste.md" },
  files: { compact: false, asFiles: true },
  phone: { compact: true },
  "phone, with what it reads": { compact: true, phoneLine: "usedAndInputs" },
};

let root: Root | null = null;
afterEach(() => act(() => root?.unmount()));

/** What a reader meets, in order: words, names, roles and drawings. No styles and no wrappers. */
function read(element: Element): string[] {
  const out: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) { if (node.textContent !== "") out.push(node.textContent!); return; }
    const el = node as Element;
    const said = ["role", "aria-label", "data-testid"].map((key) => [key, el.getAttribute(key)]).filter(([, value]) => value !== null && value !== "");
    if (el.tagName.toLowerCase() === "svg") { if (el.getAttribute("data-testid") === "area-trend") out.push(`[trend ${el.querySelector("polyline")?.getAttribute("points")}]`); return; }
    if (said.length > 0) out.push(`[${said.map((pair) => pair.join(" ")).join(", ")}]`);
    el.childNodes.forEach(walk);
  };
  walk(element);
  return out;
}

function draw(props: object) {
  const onOpen = jest.fn();
  const host = document.createElement("div");
  root = createRoot(host);
  act(() => root!.render(h(ThemeProvider, null, h(MetricRows, { metrics: METRICS, onOpen, ...props } as never))));
  return { host, onOpen };
}

describe("rows", () => {
  test.each(Object.keys(CASES) as (keyof typeof CASES)[])("%s reads as it did, drawn by the package", (name) => {
    drawnByThePackage();
    expect(read(draw(CASES[name]).host)).toEqual(WAS[name]);
  });

  test("a press opens that metric, drawn by the package", () => {
    drawnByThePackage();
    for (const compact of [false, true]) {
      const { host, onOpen } = draw({ compact });
      act(() => (host.querySelectorAll('[data-testid="metric-row"]')[1] as HTMLElement).click());
      expect(onOpen.mock.calls).toEqual([["data/metrics/waste.md"]]);
    }
  });
});
