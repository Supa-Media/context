/** Types for `checkInTimes.cjs`; see that file. */

export declare const CHECK_IN_TIMES_KEY: string;
export declare const DEFAULT_CHECK_IN_TIMES: readonly number[];
export declare const MAX_CHECK_IN_TIMES: number;
export declare function areCheckInTimes(value: unknown): value is number[];
export declare function readCheckInTimes(value: unknown): number[] | null;
export declare function sayCheckInTime(at: number): string;
export declare function sayCheckInTimes(times: readonly number[]): string;
export declare function heldUntil(at: number, window: { from: number; until: number } | null | undefined): number | null;
export declare function asksForDefault(value: unknown): boolean;
