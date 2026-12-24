/** Types for `botPresence.cjs`; see that file for the reasons. */
import type { BotCard } from "./botFolders.cjs";

export type BotRuntime = "loop" | "webhook" | "runner";
export type PresenceState = "paused" | "never" | "offline" | "online";

export declare const RUNTIMES: readonly BotRuntime[];
export declare const DEFAULT_CHECK_MINUTES: 15;
export declare const MISSED_FOR_OFFLINE: 3;
export declare function botRuntime(props: Record<string, unknown> | null | undefined, reach?: unknown): BotRuntime;
export declare function checkMinutes(props: Record<string, unknown> | null | undefined): number;
export declare function isPaused(props: Record<string, unknown> | null | undefined): boolean;
export declare function cadenceWords(minutes: number): string;
export declare function wakeWords(runtime: BotRuntime, minutes: number, on?: "computer" | "cloudflare"): string;
export declare function runtimeLabel(runtime: BotRuntime): string;
export declare function backupOf(cards: readonly BotCard[], card: BotCard): { name: string; card: BotCard } | { name: string; refused: string } | null;
export declare function presenceOf(input: {
  props: Record<string, unknown> | null | undefined;
  checkedAt: number | null | undefined;
  now: number;
  minutes?: number;
  /** When the oldest mail its bot hasn't read arrived; says whether a Context managed bot missed its run. */
  unreadSince?: number | null;
  /** A Context managed bot's batch window in minutes, when the caller read the card already. */
  managedBatch?: number | null;
}): { state: PresenceState; missed: number; lastAt: number | null; managed?: true; /** Said for a bot on a lent computer. */ on?: "computer"; overdueSince?: number };
export declare function managedBatchOf(props: Record<string, unknown> | null | undefined, managedBatch?: number | null): number | null;
/** Where a managed bot is run. */
export declare function managedOn(props: Record<string, unknown> | null | undefined): "computer" | "cloudflare";
export declare function managedOverdueMs(batchMinutes: number): number;
export declare const RUN_GRACE_MINUTES: number;
export declare function offlineAfterMs(minutes: number): number;
