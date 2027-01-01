/** What the page hands the list and the chart: the areas, who holds each, how its number is doing, and where a press goes. */
import type { GestureResponderEvent } from "react-native";
import type { ComponentType, ReactNode } from "react";
import type { Face } from "@context/sdk/folder";
import type { StatusTone } from "@context/sdk/screens";
import type { FileKind } from "../rules/files.js";
import type { AreaNode } from "../rules/seat.js";
import type { Choice } from "./Pick";
import type { Draft } from "./routineDraft";

export type { AreaNode };
export type Seat = AreaNode["seat"];

/** An area's one number, already read and judged by the host. */
export interface AreaMetric {
  readonly label: string;
  /** Null before the first reading. */
  readonly value: string | null;
  /** The target in words, `aim 100+`; "" when none is set. */
  readonly goal: string;
  /** The time it covers, where its name does not say; "" otherwise. */
  readonly period: string;
  /** How it stands, or null when nothing can be said. */
  readonly status: { readonly tone: StatusTone; readonly words: string } | null;
  /** Hidden from the reader, still being read, or against a target nobody has agreed: drawn quietly. */
  readonly quiet: boolean;
  /** The bar of how far its goal has been climbed, for the top box; it draws nothing for a limit. */
  readonly climbed: ReactNode;
  /** Its verdict, sources and date, for a pointer's hover. */
  readonly tip: string;
  /** All of it, for a screen reader. */
  readonly spoken: string;
}

/** What was pressed, or where a right-click fell. The host puts the menu there. */
export type MenuFrom = GestureResponderEvent | { readonly x: number; readonly y: number };

export interface AreasPageProps {
  /** Rooted at the open folder. */
  tree: AreaNode;
  /** The top's name: the workspace's in the Areas folder itself, else the area's. */
  rootTitle: string;
  /** The open folder is an area itself, so what it holds are sub-areas. */
  inside: boolean;
  /** A phone. */
  compact: boolean;
  nameOf: (seat: Seat) => string;
  faceOf: (owner: string | null) => Face;
  label: (owner: string) => string;
  /** One line on how to reach an owner; "" when unknown. */
  reach: (owner: string) => string;
  metricOf: (seat: Seat) => AreaMetric | null;
  /** The mail waiting for the bot that holds or acts for an area. */
  Mail: ComponentType<{ seat: Seat }>;
  /** Whether an area's sub-areas are showing. The host keeps it for the viewer. */
  isOpen: (folder: string) => boolean;
  toggle: (folder: string) => void;
  /** The area open in the side panel. */
  selected: string | null;
  onArea: (folder: string) => void;
  onMenu: (seat: Seat, from: MenuFrom) => void;
  /** Adds an area under another; null for somebody who may not. */
  onAdd: ((parent: Seat) => void) | null;
  /** Puts an owner on an area with none; null for somebody who may not. */
  onAssign: ((seat: Seat) => void) | null;
}

// ---- One area, in the side panel ----

/** A goal: more is better or less is, and how much. */
export interface AreaGoal {
  /** The shape's words, `At least`; null for a goal written in words with no number, which has none. */
  readonly shape: string | null;
  readonly shapes: readonly Choice[];
  /** The rest as written: `100`, `$500`, `100 by Dec 31`; "" when none is set. */
  readonly bar: string;
  /** Null for somebody who may not change it. */
  readonly save: ((shape: string | null, bar: string) => void) | null;
}

export interface PanelMetric extends AreaMetric {
  readonly goalLine: AreaGoal;
  /** Its readings over time, drawn to the panel's width; null with too few to draw. */
  readonly trend: ReactNode;
  /** Whether it will get there in time; "" when nothing can be said. */
  readonly pace: string;
  /** The time it covers, its latest day and where the readings come from. */
  readonly about: string;
  /** The target is waiting for somebody to agree it. `agree` is null for somebody who may not. */
  readonly proposed: { readonly agree: (() => void) | null } | null;
}

export interface PanelProject {
  readonly folder: string;
  readonly name: string;
  readonly status: { readonly tone: StatusTone; readonly words: string };
  /** The sub-area it serves, or the area a choice serves now; "" for none. */
  readonly where: string;
  readonly owner: string | null;
}

export interface PanelProjects {
  readonly now: readonly PanelProject[];
  readonly rest: readonly PanelProject[];
  /** "3 not started · 1 done". */
  readonly restWords: string;
  /** Those that could be attached here. */
  readonly choices: readonly PanelProject[];
  readonly open: (folder: string) => void;
  /** Attaches a project, or takes one off; null for somebody who may not. */
  readonly attach: ((folder: string, on: boolean) => void) | null;
}

export interface PanelNote {
  readonly path: string;
  readonly name: string;
  readonly kind: FileKind;
}

export interface AreaPanelProps {
  node: AreaNode;
  title: string;
  /** The top of the page, which is open already. */
  top: boolean;
  /** A phone. */
  compact: boolean;
  /** Why the last change was not saved. */
  problem: string | null;
  /** The panel's own line: where the area is, Expand and Close. */
  head: ReactNode;
  metric: PanelMetric | null;
  /** Picks the area's metric; null for somebody who may not. */
  onPick: (() => void) | null;
  /** How the area helps the objective: the word said, the words there are, and what the one said means. Null where it isn't shown. */
  helps: {
    readonly said: string | null;
    readonly detail: string;
    readonly words: readonly Choice[];
    readonly save: ((word: string | null) => void) | null;
  } | null;
  projects: PanelProjects | null;
  notes: readonly PanelNote[];
  faceOf: (owner: string | null) => Face;
  label: (owner: string) => string;
  nameOf: (seat: Seat) => string;
  metricOf: (seat: Seat) => AreaMetric | null;
  /** Drawn by whoever has them, each null where there is nothing to show. */
  owner: ReactNode;
  routines: ReactNode;
  mail: ReactNode;
  rules: ReactNode;
  /** Shows a sub-area here. */
  onPeek: (folder: string) => void;
  /** Opens an area's own page, or a note. */
  onOpen: (path: string) => void;
}

// ---- An area's routines: jobs Context sends its bot on a schedule ----

export interface RoutineLine {
  readonly path: string;
  readonly title: string;
  /** "Weekdays at 10 am · next Mon 10 am", then whose work it is when it says; "Paused" first where it is. */
  readonly when: string;
  /** Why it won't run; null when it will. */
  readonly problem: string | null;
  /** How its last run went: `"asking"` until that is known, null where it can't be. */
  readonly last: { readonly tone: StatusTone; readonly words: string; readonly detail: string } | "asking" | null;
  /** The whole row, for a screen reader. */
  readonly label: string;
  /** Sends it to the bot now, out of turn: null once sent, or why not. Null where there is nothing to send. */
  readonly run: (() => Promise<string | null>) | null;
}

/** What the editor asks of the host: how a draft reads, and saving it. */
export interface RoutineWrites {
  /** "Weekdays at 9 am and 1 pm, New York time."; "" when it can't be said. */
  readonly words: (draft: Draft) => string;
  /** What a failed save says. */
  readonly errorWords: (error: unknown, otherwise: string) => string;
}

export interface AreaRoutinesProps extends RoutineWrites {
  /** A phone. */
  compact: boolean;
  routines: readonly RoutineLine[];
  /** The bot's week here, or that no bot holds the area: `"asking"` until known, null for nothing to say. */
  week: { readonly words: string; readonly warn: boolean } | "asking" | null;
  /** What an area with none says. */
  none: string;
  /** Turns on pulse checks: what that adds, and doing it. Null where they run already, or for somebody who may not. */
  pulse: { readonly adds: string; readonly turnOn: () => Promise<string | null> } | null;
  /** A routine as its note is now. */
  draftOf: (path: string) => Draft | null;
  /** Writes a new routine and opens it: null once written, or why not. Null for somebody who may not. */
  create: ((draft: Draft) => Promise<string | null>) | null;
  /** Writes one change: where the routine is after it, or why not. Null for somebody who may not. */
  change: ((path: string, before: Draft, after: Draft) => Promise<{ readonly path: string } | { readonly problem: string }>) | null;
  /** Opens a routine's note, whose text is the job. */
  open: (path: string) => void;
}

// ---- Picking an area's metric ----

export interface MetricChoice {
  readonly path: string;
  readonly name: string;
  /** "Stripe + Cloudflare · used by Finance". */
  readonly from: string;
  /** Its latest value, or why there is none; null while it is being worked out. */
  readonly value: string | null;
  /** Its readings in a small line; null with too few. */
  readonly trend: ReactNode;
  /** Another metric before it has this name, so it can't be picked. */
  readonly taken: boolean;
}

export interface MetricPickerProps {
  /** The area's name. */
  area: string;
  /** A phone. */
  compact: boolean;
  metrics: readonly MetricChoice[];
  /** The metrics have come: none is then "no metrics", not "not read yet". */
  known: boolean;
  /** The metric it has now, by path; null for none, or for one only the area's own sheet reads. */
  current: string | null;
  goal: { readonly shape: string; readonly shapes: readonly Choice[]; readonly bar: string };
  /** When the number will read as on track, in a sentence. */
  judged: (shape: string, bar: string) => string;
  /** The note it is saved in. */
  savedIn: string;
  /** Makes a metric; null for somebody who may not. */
  onNew: (() => void) | null;
  /** Connects a source; null for somebody who may not. */
  onConnect: (() => void) | null;
  /** Null once saved, or why not. */
  onSave: (path: string, shape: string, bar: string) => Promise<string | null>;
  onClose: () => void;
}
