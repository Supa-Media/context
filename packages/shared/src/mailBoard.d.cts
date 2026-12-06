/** Types for `mailBoard.cjs`; see that file for the reasons. */

export declare const BOARD_PATH: "board.md";
export declare const BOARD_KEPT_DAYS: number;
export declare const BOARD_KEPT_MS: number;
export declare const BOARD_VISIBILITY: "team";
export declare const MAX_BOARD_MENTIONS: number;
export declare function isBoardPath(path: unknown): boolean;
export declare function boardTextRefusal(text: unknown): string | null;
export declare function boardPostRefusal(post: { visibility?: string; to?: string; mailKind?: string; text?: string }): string | null;
export declare function pruneBoard(events: readonly { kind: string; thread?: string; at: string; start?: number; end?: number }[], nowMs: number): { from: number; to: number; insert: string }[];
export declare function boardLive<T extends { kind: string; thread?: string; at: string }>(events: readonly T[], nowMs: number): T[];
export declare function boardMentions(text: unknown): string[];
