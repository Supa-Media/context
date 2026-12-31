/** Types for `botSign.cjs`; see that file for the reasons. */
export type SignWord = "paused" | "stopped" | "offline";
export type WhyKind = "card" | "budget" | "limit" | "stopped" | "sign-in" | "access" | "failing" | "stuck" | "checks";

/** One thread a bot is on now; only for a reader who may see it. */
export interface BotWork {
  thread: string;
  /** A reply on its way beside the run, the run it was started for, a claim the run holds, or a run that ended badly. */
  how: "quick" | "run" | "main" | "stopped" | "waiting";
  since: number;
  until: number;
  /** What it says it is doing. */
  step?: string;
}
/** What is known of a bot now. Times are milliseconds. */
export interface BotSign {
  /** Context runs it, so it takes up its mail at once; others wait for their next check-in. */
  here: boolean;
  running: boolean;
  /** Only when something is wrong. */
  word?: SignWord;
  /** Why, for the bot's own person alone. */
  why?: { kind: WhyKind; since?: number; until?: number; count?: number };
  /** When `word` or `running` stops being true by itself. */
  until?: number;
  /** Short names. `backup` is null for none; `first` and `retryAt` only while it runs on its backup. */
  model?: string;
  first?: string;
  backup?: string | null;
  retryAt?: number;
  work?: BotWork[];
}
export interface BotHealthSent {
  running: { model: string | null; backup: boolean; until: number } | null;
  problem: { kind: "limit" | "stopped" | "sign-in" | "access" | "failing" | "stuck"; since: number; until: number; count?: number; next?: number } | null;
  backup: { model: string | null; until: number } | null;
  spend: { usd: number; raised: number; until: number } | null;
}
export interface BotWorkSent extends Omit<BotWork, "thread"> {
  note: string;
  thread: string;
}
export declare const MAX_WORK: number;
export declare const SIGN_WORDS: readonly SignWord[];
export declare const WHY_KINDS: readonly WhyKind[];
export declare const WORK_HOW: readonly BotWork["how"][];
export declare function botSign(bot: { props: Record<string, unknown> | null | undefined; health?: BotHealthSent | null; checkedAt?: number | null; tellWhy?: boolean; now: number }): BotSign;
export declare function readBotSign(value: unknown): BotSign | null;
export declare function readHealth(value: unknown): BotHealthSent | null;
export declare function readWork(value: unknown): BotWorkSent[] | null;
export declare function shortModel(id: unknown): string | null;
