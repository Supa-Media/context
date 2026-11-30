/** Types for `threadsFold.cjs`; see that file. */

export interface FoldedThread {
  id: string;
  title: string;
  description: string;
  status: "open" | "finished";
  texts: string[];
  at: number;
  last: number;
}
export declare const THREADS_SUFFIX: string;
export declare const MAX_LISTED: number;
export declare const TITLE_CHARS: number;
export declare const DESCRIPTION_CHARS: number;
export declare function foldThreads(entries: unknown): { threads: FoldedThread[]; start: number | null };
export declare function listedThreads(threads: FoldedThread[], max?: number): FoldedThread[];
export declare function threadsChat(chat: string): string;
export interface ThreadsLedger {
  read(chat: string, options: { after: number; limit: number }): Promise<{ entries?: unknown[]; next?: number } | null | undefined>;
}
export declare function readThreads(ledger: ThreadsLedger | null | undefined, chat: string): Promise<{ threads: FoldedThread[]; start: number | null; entries: unknown[] }>;
