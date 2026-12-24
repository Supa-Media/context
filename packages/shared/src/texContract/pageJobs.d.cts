/** Types for `pageJobs.cjs`; see that file. */

export declare const SLOTS: number;
export declare const EARLIER_SHOWN: number;
export declare function readJob(raw: unknown): any;
export declare function jobSummary(job: any, slot?: number | null): any;
export declare function jobDetail(job: any, slot?: number | null): any;
export declare function slotsOf(jobs: any[]): Map<string, number>;
export declare function dayOf(ms: number, timeZone?: string | null): string;
export declare function jobsOverview(jobs: any[], now: number, options?: { timeZone?: string | null; waitingMail?: number }): any;
export declare function fetchPageJobs(env: unknown, chat: unknown, now?: number): Promise<{ now: number; jobs: any[]; people?: string }>;
export declare function steerPageJob(env: unknown, chat: unknown, steer: { id: string; text?: string; stop?: boolean }): Promise<boolean>;
export declare function answerPageAsk(env: unknown, chat: unknown, ask: unknown, yes: boolean): Promise<{ ok: boolean; error?: string }>;
export declare function tellCheckInTimes(env: unknown, userId: unknown, times: readonly number[]): Promise<boolean>;
