/** Types for `turnWords.cjs`; see that file. */

export type ChatTurn = { role: "user" | "assistant"; text: string };
export declare const MAX_ANSWER: number;
export declare const MAX_CHAT_TURNS: number;
export declare const MAX_TURN_CHARS: number;
export declare function wordsOfTurn(history: Array<{ role?: string; text?: string }>, question: string): string;
export declare function chatTurnsIn(entries: unknown, options?: { group?: boolean }): ChatTurn[];
export declare function keptTurns(value: unknown): ChatTurn[];
