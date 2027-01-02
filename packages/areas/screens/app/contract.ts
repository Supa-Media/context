/**
 * What the Areas app's own pages are handed: areas already read and judged, the drawings only the host has, and where a
 * press goes. Nothing here reads a note. A press that somebody may not make is null, and its control isn't drawn.
 */
import type { ComponentType, ReactNode } from "react";
import type { Answer, Question } from "../../rules/checkIns.js";
import type { AreaStanding } from "../../rules/standing.js";

export type State = AreaStanding["state"];

/** Drawn by the host: a hand-drawn mark is part of Context, not of one app. None of them says anything to a screen reader. */
export interface Drawings {
  /** A ring with a tick, a stroke `part` of the way round, or dashes. One `seed` keeps one drawing. */
  Ring: ComponentType<{ state: State; part: number; seed: string; size: number }>;
  /** A strip of masking tape behind its words. */
  Tape: ComponentType<{ seed: string; children: ReactNode }>;
  /** A pencil line and a dashed goal, as wide as its box. */
  Line: ComponentType<LineDrawing & { seed: string; height: number; state: State; /** What the goal line says, "aim 60%"; no words without it. */ aim?: string; /** Who spoke, at which point. */ faces?: readonly { readonly at: number; readonly who: string }[]; /** The thin one in a row: no goal, no labels. */ thin?: boolean }>;
  Face: ComponentType<{ who: string; size: number }>;
}

export interface LineDrawing {
  /** At least two. */
  readonly values: readonly number[];
  readonly goal: number | null;
  /** Each value's own day, "Dec 15"; "" where unknown. As many as `values`. */
  readonly days: readonly string[];
}

export interface AppArea {
  readonly folder: string;
  readonly name: string;
  /** What good looks like, one sentence; "" when nobody has written it. */
  readonly good: string;
  readonly standing: AreaStanding;
  /** How far round its ring goes, 0 to 1. */
  readonly part: number;
  /** Its main number; null for an area with none, or before its first reading. */
  readonly number: { readonly value: string; /** "aim 60%"; "" with no goal. */ readonly aim: string } | null;
  /** Null with fewer than two readings. */
  readonly line: LineDrawing | null;
  /** How the last eight check-ins went, oldest first; empty when nobody is asked about it. */
  readonly weeks: readonly ("Good" | "Slipping" | null)[];
  /** When the first and the last of `weeks` were: "7 weeks ago" and "This week". */
  readonly weeksFrom: string;
  readonly weeksTo: string;
}

export interface Shared {
  /** A phone. */
  readonly compact: boolean;
  readonly draw: Drawings;
  /** A person as people call them: "Ada". */
  readonly label: (who: string) => string;
  /** "Today", "Monday", "Dec 7". */
  readonly dayOf: (at: number) => string;
}

export interface AreasSideProps extends Shared {
  readonly areas: readonly AppArea[];
  /** The area open, or null on the first page. */
  readonly open: string | null;
  readonly onHome: () => void;
  readonly onArea: (folder: string) => void;
  readonly onAdd: (() => void) | null;
}

export interface AreasHomeProps extends Shared {
  readonly areas: readonly AppArea[];
  /** When somebody last answered; null when nobody has. */
  readonly last: number | null;
  /** How many areas wait for the reader's own answer. Null for somebody who can't check in. */
  readonly waiting: number | null;
  readonly onCheckIn: (() => void) | null;
  /** Whether the reader can answer about it on its own page, so "Say why" leads somewhere. */
  readonly canSay: (folder: string) => boolean;
  readonly onArea: (folder: string) => void;
  readonly onAdd: (() => void) | null;
  /** The Areas folder itself: every area as a list or a chart, and the workspace's own goal. */
  readonly onFolder: () => void;
}

export interface AreaNumber {
  readonly name: string;
  /** "48 s, under 60 s", or "No readings yet". */
  readonly words: string;
  readonly state: State;
}

export interface AreaPageProps extends Shared {
  readonly area: AppArea;
  /** What people said, newest first. */
  readonly said: readonly Answer[];
  readonly others: readonly AreaNumber[];
  readonly checkIns: readonly { readonly folder: string; /** "Every Monday at 9:00 AM" */ readonly when: string; /** "Asks Ada and Kim" */ readonly asks: string }[];
  /** Null where the Projects app is off. */
  readonly projects: readonly { readonly folder: string; readonly name: string; readonly words: string }[] | null;
  /** Says how it is going, here and now: null once kept, or why not. Null where there is no check-in to answer, or the one there is asks more than this. */
  readonly onSay: ((standing: "Good" | "Slipping", words: string) => Promise<string | null>) | null;
  /** What is half written at the foot of each area, kept while somebody looks at another one. */
  readonly drafts: Map<string, { standing: "Good" | "Slipping" | null; words: string }>;
  readonly onEdit: (() => void) | null;
  readonly onAddNumber: (() => void) | null;
  readonly onAddCheckIn: (() => void) | null;
  readonly onCheckInNote: (folder: string) => void;
  readonly onProject: (folder: string) => void;
  /** The area as its folder: its notes, routines, owner and mail. */
  readonly onFolder: () => void;
}

/** One area one check-in asks the reader about. */
export interface CheckInItem {
  readonly id: string;
  readonly area: Pick<AppArea, "folder" | "name" | "good">;
  readonly questions: readonly Question[];
  /** What was said last time, by anybody. */
  readonly last: Answer | null;
}

export interface CheckInFlowProps extends Shared {
  /** Fixed when the page opens: one that is answered stays in the count. */
  readonly items: readonly CheckInItem[];
  /** "Monday": when it asks next; "" when nothing will. */
  readonly next: string;
  /** Null once kept, or why not. */
  readonly onAnswer: (item: CheckInItem, values: Readonly<Record<string, string>>) => Promise<string | null>;
  readonly onClose: () => void;
}

export interface NewAreaProps extends Shared {
  /** The areas there already are, when this is the first visit; empty for one more. */
  readonly areas: readonly Pick<AppArea, "folder" | "name" | "good">[];
  /** The first visit says what an area is. */
  readonly first: boolean;
  /** Null once made, or why not. */
  readonly onMake: (name: string, good: string) => Promise<string | null>;
  readonly onClose: () => void;
}

/** A check-in, opened: an ordinary note. */
export interface CheckInNoteProps extends Shared {
  readonly title: string;
  readonly when: { readonly every: "day" | "week" | "2 weeks" | "month"; readonly on: number | null; readonly at: { readonly hour: number; readonly minute: number } };
  /** "Every Monday at 9:00 AM". */
  readonly whenWords: string;
  /** "Lin and Kim", "everyone". */
  readonly asks: string;
  /** "Team energy". */
  readonly about: string;
  readonly paused: boolean;
  /** The note's own words, above its questions; "" for none. */
  readonly intro: string;
  readonly questions: readonly Question[];
  /** Newest first. */
  readonly answers: readonly Answer[];
  /** Null once kept, or why not. */
  readonly onWhen: ((when: CheckInNoteProps["when"]) => Promise<string | null>) | null;
  readonly onPause: ((paused: boolean) => Promise<string | null>) | null;
  readonly onQuestion: ((question: { readonly ask: string; readonly type: "line" | "number" | "checkbox" }) => Promise<string | null>) | null;
  /** Where Back goes: "Areas" or the area's name. */
  readonly backTo: string;
  /** The note as text, where who is asked and which areas it is about are changed too. */
  readonly onText: () => void;
  readonly onBack: () => void;
}
