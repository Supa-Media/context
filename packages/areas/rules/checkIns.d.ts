/** A check-in: a data source that asks people how an area is doing (`data/<name>/about.md` and its `answers.csv`). */
import type { Lines } from "../../shared/src/areaLines.cjs";

/** One question: a field of the note's form block. `ask` is the wording shown, the field's name where it has none. */
export interface Question {
  readonly name: string;
  readonly ask: string;
  readonly type: "line" | "text" | "select" | "number" | "date" | "checkbox";
  readonly required: boolean;
  readonly options?: readonly string[];
  readonly max?: number;
  readonly min?: number;
}

/** What `parseFormBlocks` gives for one block of the note. */
export interface FormRead {
  readonly config?: { readonly id: string; readonly responses: string; readonly submit?: "member" | "editor" | "owner"; readonly fields: readonly (Omit<Question, "ask"> & { readonly ask?: string })[] };
  readonly error?: string;
}

export interface CheckIn {
  /** Its folder, `data/team-check-in`. */
  readonly folder: string;
  readonly title: string;
  /** Area folders, as written, without a last slash. */
  readonly areas: readonly string[];
  readonly every: "day" | "week" | "2 weeks" | "month";
  /** 0 to 6 from Sunday for a week, 1 to 31 or -1 (the last) for a month, null for a day. */
  readonly on: number | null;
  readonly at: { readonly hour: number; readonly minute: number };
  readonly timeZone: string;
  /** As written, `@` kept. Empty means whoever made it. */
  readonly asks: readonly string[];
  /** Ask once more a day later. */
  readonly remind: boolean;
  readonly paused: boolean;
  readonly formId: string;
  /** The least somebody has to be for the form to take their answer. */
  readonly answersFrom: "member" | "editor" | "owner";
  /** Where its answers are kept. */
  readonly responses: string;
  /** Without the `area` field, which is never a question to read out. */
  readonly questions: readonly Question[];
}

export interface Round {
  /** When this round opened, in ms. Two looks at one round give the same number. */
  readonly opened: number;
  /** When it asks once more; null when it doesn't. */
  readonly remindAt: number | null;
  /** When the next one opens. */
  readonly next: number;
}

/** A row of the answers sheet, as `parseResponsesFile` gives it. */
export interface AnswerRow {
  readonly id: string;
  readonly by: string;
  /** An ISO time. */
  readonly at: string;
  readonly values: Readonly<Record<string, string>>;
}

export interface Answer {
  readonly id: string;
  readonly by: string;
  readonly at: number;
  readonly area: string;
  /** Null where the form asks nothing called `standing`, or nobody answered it. */
  readonly standing: "Good" | "Slipping" | null;
  /** The first `text` or `line` answer: what is happening. */
  readonly words: string;
  /** Which question `words` answers; null without words. */
  readonly wordsFrom: string | null;
  /** Everything else that was answered, in the form's order. */
  readonly rest: readonly { readonly ask: string; readonly value: string }[];
}

/** Null when the note isn't a check-in at all; `problem` is a sentence naming the line that is wrong. */
export declare function checkInOf(folder: string, properties: Lines, form: FormRead | null): { readonly checkIn: CheckIn } | { readonly problem: string } | null;
export declare function roundAt(checkIn: CheckIn, now: number): Round;
/** Oldest first. A row about an area this check-in doesn't name, or with no time, is left out. */
export declare function answersOf(checkIn: CheckIn, rows: readonly AnswerRow[]): Answer[];
/** The areas `who` still has to answer in the round open now, in the note's order; none when paused. */
export declare function stillToAnswer(checkIn: CheckIn, answers: readonly Answer[], who: string, now: number): string[];
/** Whether `who` (`@ada`) is asked. `others` are the other names they answer for: the positions they hold. */
export declare function isAsked(checkIn: CheckIn, who: string, others: readonly string[], madeBy: string | null): boolean;
/** "Every Monday at 9:00 AM", "Every day at 7:30 AM", "Every other Monday at ...", "The 1st of every month at ...". */
export declare function whenWords(checkIn: CheckIn): string;
/** The front matter a change to how often, which day or what time writes. */
export declare function whenChanges(when: Pick<CheckIn, "every" | "on" | "at">): [string, string | null][];
