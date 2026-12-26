/** Types for `flags.cjs`; see that file for the rules and the reasons. */

export type FlagMode = "off" | "people" | "everyone";

export interface FlagInfo {
  label: string;
  description: string;
  /** `YYYY-MM-DD`, the day the flag was added. */
  added: string;
  /** `YYYY-MM-DD`, at most `MAX_FLAG_DAYS` after `added` (unless `longLived: true`). */
  expires: string;
  /** On for everyone by default unless the console's row overrides it (e.g. `off` for rollback). */
  defaultOn?: boolean;
  /** On for staff unless the console's row is set to `off`. */
  staff?: boolean;
  /** Only when Seyi explicitly asked to keep the flag past `MAX_FLAG_DAYS`. */
  longLived?: boolean;
  /** Changes who can reach something, or can't be undone by setting it back: only a person sets it, in the console. */
  guarded?: boolean;
}

export declare const FLAGS: Readonly<Record<string, FlagInfo>>;
/** Launched flags an earlier app update still asks about: on for everybody, read by no code here. */
export declare const LAUNCHED_FLAGS_OLD_APPS_ASK: readonly string[];
export declare const FLAG_MODES: readonly FlagMode[];
export declare const MAX_FLAG_DAYS: number;
export declare const FLAG_DUE_DAYS: number;
export declare function isFlagId(value: unknown): value is string;
export declare function daysLeft(flag: Pick<FlagInfo, "expires">, today: string): number;
export declare function todayOf(now?: number): string;
export declare function flagProblems(flags: Readonly<Record<string, unknown>>, today: string): string[];
