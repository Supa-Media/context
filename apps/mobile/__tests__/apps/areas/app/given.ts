/** Made-up areas and stand-in drawings, shared by the tests of the Areas app's pages. Say what was drawn, never how. */
import { act, createElement, type ComponentType, type ReactNode } from "react";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { createRoot, type Root } from "react-dom/client";
import type { AppArea, Drawings, Shared } from "@context/areas/screens/app/contract";
import type { Answer } from "@context/areas/rules/checkIns.js";
import { all, one, press, strip } from "../../../projectPage/fixtures";

export { all, one, press };

const drawn = (what: string, data: Record<string, unknown>, children?: ReactNode) =>
  createElement("span", { "data-drawn": what, ...Object.fromEntries(Object.entries(data).map(([key, value]) => [`data-${key}`, typeof value === "string" ? value : JSON.stringify(value)])) }, children);

export const draw: Drawings = {
  Ring: ({ state, part }) => drawn("ring", { state, part }),
  Tape: ({ children }) => drawn("tape", {}, children),
  Line: ({ values, goal, faces = [], thin = false, state }) => drawn("line", { values, goal, faces, thin, state }),
  Face: ({ who }) => drawn("face", { who }),
};

/** Noon on a day of December 2026, and the words the host would say for it. */
export const dec = (day: number) => Date.UTC(2026, 11, day, 17);
export const shared = (more: Partial<Shared> = {}): Shared => ({
  compact: false,
  draw,
  label: (who) => ({ ada: "Ada", kim: "Kim", lin: "Lin" })[who.replace(/^@/, "").toLowerCase()] ?? who,
  dayOf: (at) => `Dec ${new Date(at).getUTCDate()}`,
  ...more,
});

export const answer = (by: string, day: number, standing: Answer["standing"], words = "", rest: Answer["rest"] = []): Answer => ({ id: `${by}-${day}`, by, at: dec(day), area: "areas/signups", standing, words, wordsFrom: words ? "happening" : null, rest });

export const area = (name: string, state: AppArea["standing"]["state"], more: Partial<Omit<AppArea, "standing">> & { standing?: Partial<AppArea["standing"]> } = {}): AppArea => {
  const { standing, ...rest } = more;
  return {
    folder: `areas/${name.toLowerCase().replace(/ /g, "-")}`,
    name,
    good: "",
    part: state === "fine" ? 1 : 0.5,
    number: null,
    line: null,
    weeks: [],
    weeksFrom: "7 weeks ago",
    weeksTo: "This week",
    ...rest,
    standing: { state, since: "", sinceAt: null, said: null, heard: null, quiet: state === "quiet" ? "No check-in" : "", ...standing },
  };
};

export const SIGNUPS = area("Signups", "slipping", {
  good: "Good means most people who try it sign up.",
  number: { value: "44%", aim: "aim 60%" },
  line: { values: [62, 57, 50, 44], goal: 60, days: ["Dec 1", "Dec 8", "Dec 15", "Dec 22"] },
  standing: { since: "Dec 8", said: answer("ada", 22, "Slipping", "The new form loses people on step 2.") },
});
export const FINANCE = area("Finance", "slipping", { number: { value: "$919", aim: "under $600" }, line: { values: [520, 919], goal: 600, days: ["", ""] } });
export const ENERGY = area("Team energy", "slipping", { weeks: [null, "Good", "Good", "Slipping"], standing: { since: "Dec 21", said: answer("lin", 21, "Slipping", "Two people are away.") } });
export const SEARCH = area("Search", "fine", { number: { value: "84%", aim: "aim 80%" }, line: { values: [70, 84], goal: 80, days: ["", ""] } });
export const HIRING = area("Hiring", "fine", { weeks: ["Good"], standing: { heard: answer("kim", 21, "Good"), said: null } });
export const BRAND = area("Brand", "quiet");

/** Words drawn outside a Text stop the iPhone app. The web only complains, so what it says is kept and fails the test. */
const loose: string[] = [];
const complain = console.error;
console.error = (...said: unknown[]) => void (String(said[0]).includes("Unexpected text node") ? loose.push(said.map(String).join(" ")) : complain(...said));

let mounted: Root | null = null;
let container: HTMLElement | null = null;
export const close = () => {
  if (mounted !== null) act(() => mounted!.unmount());
  mounted = null;
  container?.remove();
  const found = loose.splice(0);
  if (found.length > 0) throw new Error(found.join("\n"));
};
export async function show<Props extends object>(Page: ComponentType<Props>, props: Props): Promise<void> {
  if (mounted === null) {
    container = document.createElement("div");
    document.body.appendChild(container);
    mounted = createRoot(container);
  }
  await act(async () => mounted!.render(createElement(Page, props)));
}
/**
 * All the words on a part of the page, in reading order, with one space between two parts. However a page splits its words
 * over elements reads the same: nothing here depends on it.
 */
export const words = (id: string): string => {
  const read = (node: Node): string => (node.nodeType === 3 ? strip(node.textContent) : ` ${[...node.childNodes].map(read).join("")} `);
  return read(one(id)).replace(/\s+/g, " ").replace(/ ([?.,!])/g, "$1").trim();
};
export const label = (id: string) => one(id).getAttribute("aria-label") ?? "";
export const drawnIn = (id: string, what: string) => [...one(id).querySelectorAll<HTMLElement>(`[data-drawn="${what}"]`)].map((each) => each.dataset);
/** The box itself: a field's id may sit on the element round it. */
const box = (id: string) => { const at = one(id); return (at.matches("input, textarea") ? at : at.querySelector("input, textarea")) as HTMLInputElement; };
export const valueOf = (id: string) => box(id).value;
export async function type(id: string, text: string): Promise<void> {
  const field = box(id);
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
export const isOff = (id: string) => one(id).getAttribute("aria-disabled") === "true" || one(id).hasAttribute("disabled");
