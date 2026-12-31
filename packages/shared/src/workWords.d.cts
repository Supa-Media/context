/** Ordinary lifecycle words by status group, lower-cased. */
export const KNOWN_WORDS: Readonly<Record<"not-started" | "in-progress" | "done", readonly string[]>>;
/** A status word as compared: trimmed, lower-cased. */
export function foldStatus(word: unknown): string;
/** Whether a status says it is finished: a Done word, or a status that starts with one. */
export function isFinished(status: unknown): boolean;
/** What work somebody else holds waits for. */
export const HELD_UNTIL: string;
