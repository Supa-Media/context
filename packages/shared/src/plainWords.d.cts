/** The longest line `shortWords` keeps when nobody asks for another length. */
export const SHORT_WORDS: number;
/** Words somebody wrote as one short line, cut on a word with an ellipsis. */
export function shortWords(words: unknown, max?: number): string;
/** Every name an `owner:`, `builder:` or `assignee:` value holds. */
export function namesIn(value: unknown): string[];
/** A name without a trailing "(…)", a leading "@" or doubled spaces. */
export function plainName(words: unknown): string;
/** Whether two names read the same; two empty ones never do. */
export function sameName(a: unknown, b: unknown): boolean;
/** The column `name` (lower case) names in `names`, or undefined. */
export function columnNamed(names: string[], name: string): string | undefined;
/** The trimmed text of `row`'s `name` cell, or an empty string. */
export function cellText(row: Record<string, unknown> | null | undefined, name: string): string;
/** An `area:` line as compared: no `@`, no slashes at either end, any case. */
export function areaKey(value: unknown): string;
