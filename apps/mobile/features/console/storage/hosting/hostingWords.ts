import { formatBytes } from "../../settings/panels/premium";
import { formatCount } from "../../format";
import { EXPERIMENTAL } from "./experimental";
import type { HostingMovePlan, HostingMoveState, HostingPlace } from "../hostingMove";
import type { StatusTone } from "../../../design/components/StatusWords";

/** The words of a hosting move, apart from the screens that draw them (UI guide, section 8). */

/** `on`: the server's name, when it isn't the computer this window is on. */
export const placeName = (place: HostingPlace, on?: string): string => (place === "cloud" ? "Context Cloud" : on ?? "this computer");

const counted = (n: number, one: string) => `${formatCount(n)} ${one}${n === 1 ? "" : "s"}`;

/** "214 notes and 31 files"; no files, no mention of them. */
export function whatMoves({ notes, files }: Pick<HostingMovePlan, "notes" | "files">): string {
  if (files === 0) return counted(notes, "note");
  return notes === 0 ? counted(files, "file") : `${counted(notes, "note")} and ${counted(files, "file")}`;
}

/** The button that starts it: a verb and what it does. An empty workspace has nothing to count. */
export function moveLabel(plan: HostingMovePlan, on?: string): string {
  if (plan.notes + plan.files > 0) return `Move ${whatMoves(plan)}`;
  return plan.to === "mac" ? `Move to ${placeName("mac", on)}` : "Move to the cloud";
}

export interface ReviewRow { icon: "device" | "drive" | "phone" | "people" | "plugin" | "cloud"; title: string; tag?: string; value: string }

/** What is different afterwards, for the person deciding. */
export function changes(plan: HostingMovePlan, on?: string): ReviewRow[] {
  const computer = placeName("mac", on);
  const others = plan.people === 1 ? "1 other person" : `${formatCount(plan.people)} other people`;
  const people = (value: string): ReviewRow[] => (plan.people > 0 ? [{ icon: "people", title: others, value }] : []);
  if (plan.to === "mac") {
    return [
      on === undefined
        ? { icon: "device", title: "On this computer", tag: EXPERIMENTAL, value: "Opens and saves with no internet." }
        : { icon: "drive", title: `On ${on}`, tag: EXPERIMENTAL, value: "The notes are kept there. Nobody has to be signed in on it." },
      { icon: "phone", title: on === undefined ? "Your other devices and AI apps" : "Your devices and AI apps", value: `Work while ${computer} is ${on === undefined ? "awake" : "on"} and online.` },
      ...people(`Keep opening and changing what’s shared with them, while ${computer} is ${on === undefined ? "awake" : "on"} and online.`),
      { icon: "cloud", title: "Cloud copy", value: "Stays as a read-only backup, with the history and sharing." },
    ];
  }
  return [
    { icon: "phone", title: "Every device", value: `Works any time, even when ${computer} is off.` },
    ...people("Open what you’ve shared with them. Everything else stays private to you."),
    { icon: on === undefined ? "device" : "drive", title: `Copy on ${computer}`, value: "Stays as a read-only backup." },
  ];
}

export const planSize = (plan: HostingMovePlan): string =>
  `${plan.files > 0 ? "Notes, files and folders move." : "Notes and folders move."}${plan.to === "mac" ? "" : " History carries on from the cloud’s copy."}${plan.bytes > 0 ? ` ${formatBytes(plan.bytes)}.` : ""}`;

export interface MoveStep { key: "copying" | "checking" | "switching"; title: string; tone: StatusTone; value: string }

/** The three steps of a move under way. Nothing is new anywhere until the last one ends. */
export function moveSteps(state: Extract<HostingMoveState, { kind: "moving" }>, on?: string): MoveStep[] {
  const order = ["copying", "checking", "switching"] as const;
  const at = order.indexOf(state.step);
  const count = state.total === 0 ? "Getting ready" : `${formatCount(state.done)} of ${formatCount(state.total)}`;
  const words = {
    copying: { title: `Copy to ${placeName(state.to, on)}`, now: state.preparing ? "Getting storage ready in Context Cloud. This takes about 5 minutes." : count, done: "Everything copied", later: "" },
    checking: { title: "Check everything", now: state.total === 0 ? count : `${count} match`, done: "Everything matches", later: "Starts when the copy is done" },
    switching: { title: "Switch over", now: "Switching now", done: "Done", later: "Starts when everything matches" },
  };
  return order.map((key, index) => {
    const { title, now, done, later } = words[key];
    if (index < at) return { key, title, tone: "ok", value: done };
    return index === at ? { key, title, tone: "track", value: now } : { key, title, tone: "quiet", value: later };
  });
}

/** The same three steps where one of them stopped it: what was done, why it stopped, and what never began. */
export function stoppedSteps(to: HostingPlace, at: { step: MoveStep["key"]; done: number; total: number }, message: string, on?: string): MoveStep[] {
  const steps = moveSteps({ kind: "moving", to, ...at }, on);
  const stopped = steps.findIndex(({ key }) => key === at.step);
  return steps.map((step, index) => (index < stopped ? step : index === stopped ? { ...step, tone: "blocked", value: message } : { ...step, value: "Not started" }));
}

/** How far along the whole move is, copy and check each half of it. */
export function movePercent(state: Extract<HostingMoveState, { kind: "moving" }>): number {
  if (state.step === "switching") return 100;
  const part = state.total === 0 ? 0 : Math.min(1, state.done / state.total);
  return Math.round((state.step === "copying" ? part : 1 + part) * 50);
}

const SHOWN_ITEMS = 5;
/** The first few names of what did not copy, and how many more there are. */
export function failedItems(items: readonly string[] | undefined): { shown: readonly string[]; more: number } {
  const all = items ?? [];
  return { shown: all.slice(0, SHOWN_ITEMS), more: Math.max(0, all.length - SHOWN_ITEMS) };
}
