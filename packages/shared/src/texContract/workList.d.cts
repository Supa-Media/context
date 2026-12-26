/** Types for `workList.cjs`; see that file. */

export type ThreadState = "working" | "waiting" | "review" | "done" | "failed";
export type StepState = "todo" | "doing" | "done";

export interface WorkThread {
  /** `t-<number>`. */
  id: string;
  name: string;
  /** The note the work is about, or null. */
  task: string | null;
  state: ThreadState;
  engine: string;
  model: string | null;
  place: string;
  computer: string | null;
  /** The engine's own session, to resume it on the same computer. */
  session: string;
  startedAt: number;
  lastProgressAt: number;
  /** Null while it runs. */
  endedAt: number | null;
  /** `owner/repo#12`, or null. */
  pr: string | null;
  /** Failed only: a fixed word. */
  reason: string | null;
  /** The question it waits with, or what a finished one made. Absent when it says nothing. */
  say?: string;
  /** Waiting only: the answers it offers, each sent back as it is. Absent when it offers none. */
  options?: string[];
  steps: { text: string; state: StepState }[];
}

export declare const THREAD_STATES: readonly ThreadState[];
export declare const STEP_STATES: readonly StepState[];
export declare const MAX_STEPS: number;
export declare const MAX_STEP_TEXT: number;
export declare const MAX_THREAD_NAME: number;
export declare const MAX_SAY: number;
export declare const MAX_OPTIONS: number;
export declare const MAX_OPTION: number;
export declare const THREAD_ID: RegExp;
export declare function threadOf(value: unknown): WorkThread | null;
export declare function workListOf(value: unknown): { threads: WorkThread[] };
